import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
const directory = 'cloudflare/worker/migrations/'
const target = '0016_drop_ai_diagnosis.sql'
const household = '3975b870-bbfa-49fd-ae3d-d273c9f6e107'
const aiTables = ['ai_diagnoses', 'ai_execution_guard', 'ai_diagnosis_source_revision']

type Database = InstanceType<typeof DatabaseSync>

function migrateBefore(db: Database) {
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql') && name < target).sort()) {
    db.exec(readFileSync(directory + name, 'utf8'))
  }
}

function aiObjects(db: Database) {
  return db.prepare(
    "SELECT type, name FROM sqlite_schema WHERE name LIKE 'ai\\_%' ESCAPE '\\' OR name LIKE 'increment\\_ai\\_%' ESCAPE '\\' OR name = 'release_ai_execution_guard' OR sql LIKE '%ai_categor%'"
  ).all()
}

describe('0016 AI家計診断の廃止migration', () => {
  let db: Database
  beforeEach(() => {
    db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    migrateBefore(db)
    // 廃止前に診断・分類済みだった明細を用意する。
    db.exec(`
      INSERT INTO incomes(household_id,id,month,label,amount,person,created_at,updated_at) VALUES('${household}','income','202611','給与',300000,'husband','now','now');
      INSERT INTO expenses(household_id,id,month,label,amount,person,created_at,updated_at,ai_category,ai_category_source,ai_categorized_at)
        VALUES('${household}','expense','202611','食費',-20000,'wife','now','now','groceries','ai','now');
      INSERT INTO carryovers(household_id,id,month,label,amount,person,created_at,updated_at) VALUES('${household}','carryover','202611','立替',-1000,'wife','now','now');
      INSERT INTO ai_diagnoses(household_id,id,month,result_json,input_hash,analysis_version,created_at,updated_at) VALUES('${household}','diagnosis','202611','{}','hash','v1','now','now');
    `)
  })
  afterEach(() => db.close())

  it('AI用の表・トリガー・支出分類列だけを削除し、明細の値を保持する', () => {
    expect(aiObjects(db).length).toBeGreaterThan(0)
    const before = ['incomes', 'carryovers'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all())
    db.exec(readFileSync(directory + target, 'utf8'))

    expect(aiObjects(db)).toEqual([])
    for (const table of aiTables) {
      expect(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name=?").get(table)?.n).toBe(0)
    }
    expect(db.prepare('PRAGMA table_info(expenses)').all().map(column => column.name)).toEqual([
      'id', 'month', 'label', 'amount', 'person', 'is_carryover', 'created_at', 'updated_at', 'household_id',
    ])
    expect(db.prepare('SELECT * FROM expenses').all()).toEqual([{
      id: 'expense', month: '202611', label: '食費', amount: -20000, person: 'wife', is_carryover: 0,
      created_at: 'now', updated_at: 'now', household_id: household,
    }])
    expect(['incomes', 'carryovers'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all())).toEqual(before)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok')
  })

  it('適用後はAI用revision行がない世帯でも明細を追加・更新・削除できる', () => {
    db.exec(readFileSync(directory + target, 'utf8'))
    db.exec("INSERT INTO households(id,created_at) VALUES('household-b','now')")

    db.exec("INSERT INTO incomes(household_id,id,month,label,amount,person,created_at,updated_at) VALUES('household-b','b-income','202611','給与',1000,'husband','now','now')")
    db.exec("UPDATE incomes SET amount=2000 WHERE id='b-income'")
    db.exec("INSERT INTO expenses(household_id,id,month,label,amount,person,created_at,updated_at) VALUES('household-b','b-expense','202611','食費',-100,'wife','now','now')")
    db.exec("UPDATE expenses SET label='外食' WHERE id='b-expense'")
    db.exec("DELETE FROM expenses WHERE id='b-expense'")

    expect(db.prepare("SELECT amount FROM incomes WHERE id='b-income'").get()?.amount).toBe(2000)
    expect(db.prepare("SELECT COUNT(*) n FROM expenses WHERE household_id='household-b'").get()?.n).toBe(0)
    // 振込revisionなど、AI以外のトリガーは引き続き動く。
    expect(db.prepare("SELECT revision FROM month_payment_revisions WHERE household_id='household-b' AND month='202611'").get()?.revision).toBeGreaterThan(0)
  })

  it('適用前はAI用revision行のない世帯の明細追加を拒否していた', () => {
    db.exec("INSERT INTO households(id,created_at) VALUES('household-b','now')")
    expect(() => db.exec("INSERT INTO incomes(household_id,id,month,label,amount,person,created_at,updated_at) VALUES('household-b','b-income','202611','給与',1000,'husband','now','now')")).toThrow(/AI_REVISION_MISSING/)
  })
})

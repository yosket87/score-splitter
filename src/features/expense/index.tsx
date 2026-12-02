'use client'

import { SectionShell, EntryRow } from '@/components/entry-section'
import { AddEntryModal } from '@/features/add-entry'
import { EntryActions } from '@/features/entry-actions'
import { EditModal } from '@/features/edit-entry'
import { useEntryEditor } from '@/features/edit-entry/use-entry-editor'
import { updateExpense, deleteExpense, toggleExpenseCarryover } from '@/app/actions/expense'
import { formatCurrency } from '@/lib/helpers/format'
import type { Expense, Person } from '@/types'

interface ExpenseSectionProps {
  expenses: Expense[]
  month: string
  defaultPerson?: Person
}

export function ExpenseSection({ expenses, month, defaultPerson }: ExpenseSectionProps) {
  const editor = useEntryEditor(expenses)
  const carryoverExpenses = expenses.filter((e) => e.isCarryover)
  const actualTotal = expenses.filter((e) => !e.isCarryover).reduce((sum, e) => sum + e.amount, 0)

  return (
    <>
      <SectionShell
        dataSection="expense"
        title="支出"
        meta={`${expenses.length}件${carryoverExpenses.length > 0 ? ` — 繰越 ${carryoverExpenses.length}件` : ''}`}
        isEmpty={expenses.length === 0}
        emptyLabel="支出がありません"
        addSlot={<AddEntryModal type="expense" month={month} defaultPerson={defaultPerson} />}
        totalSlot={
          <div className="flex items-baseline justify-between px-3.5 py-3 border-t border-border bg-[var(--surface-total)]">
            <span className="text-[11px] text-muted-foreground font-semibold tracking-[0.8px] uppercase">
              合計
            </span>
            <span className="font-mono text-[15px] font-bold text-destructive">
              {formatCurrency(actualTotal)}
            </span>
          </div>
        }
      >
        {expenses.map((expense, i) => (
          <EntryRow
            key={expense.id}
            id={expense.id}
            label={expense.label}
            person={expense.person}
            amount={formatCurrency(expense.amount, { absolute: expense.isCarryover })}
            amountClassName={expense.isCarryover ? 'text-muted-foreground' : 'text-destructive'}
            labelClassName={expense.isCarryover ? 'text-muted-foreground' : undefined}
            personBadgeClassName={expense.isCarryover ? 'opacity-50' : undefined}
            labelBadge={
              expense.isCarryover ? (
                <span className="ml-1.5 text-[8px] px-1.5 py-0.5 rounded-full bg-accent/10 text-accent font-bold">
                  繰越
                </span>
              ) : undefined
            }
            opacity={expense.isCarryover ? 0.55 : 1}
            isLast={i === expenses.length - 1}
            actions={
              <EntryActions
                label={expense.label}
                onEdit={(trigger) => editor.openEditor(expense.id, trigger)}
                onDelete={() => deleteExpense(expense.id, month)}
                toggle={{
                  active: expense.isCarryover,
                  activeIcon: '↩',
                  inactiveIcon: '↪',
                  label: expense.isCarryover ? '繰越を解除' : '繰越にする',
                  ariaLabel: expense.isCarryover ? `${expense.label}の繰越を解除` : `${expense.label}を繰越にする`,
                  onToggle: () => toggleExpenseCarryover(expense.id, !expense.isCarryover, month),
                }}
              />
            }
          />
        ))}
      </SectionShell>
      {editor.entry && (
        <EditModal
          key={editor.entry.id}
          {...editor.entry}
          {...editor.modalProps}
          month={month}
          type="expense"
          onUpdate={updateExpense}
        />
      )}
    </>
  )
}

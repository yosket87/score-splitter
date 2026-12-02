-- 単価は1トークンあたりのnano USD（10億分の1ドル）。未設定では外部AI通信を拒否する。
CREATE TABLE ai_budget_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  daily_limit_nano_usd INTEGER CHECK(daily_limit_nano_usd > 0 AND daily_limit_nano_usd <= 9007199254740991)
);
INSERT INTO ai_budget_control(id) VALUES(1);
CREATE TABLE ai_model_prices (
  model TEXT PRIMARY KEY,
  input_nano_usd_per_token INTEGER NOT NULL CHECK(input_nano_usd_per_token BETWEEN 1 AND 1000000000),
  output_nano_usd_per_token INTEGER NOT NULL CHECK(output_nano_usd_per_token BETWEEN 1 AND 1000000000)
);
CREATE TABLE ai_household_limits (
  household_id TEXT PRIMARY KEY REFERENCES households(id),
  daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 0 AND 10000)
);
CREATE TABLE ai_budget_reservations (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id),
  run_token TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('classify','narrative')),
  model TEXT NOT NULL,
  input_tokens_limit INTEGER NOT NULL,
  output_tokens_limit INTEGER NOT NULL,
  input_nano_usd_per_token INTEGER NOT NULL,
  output_nano_usd_per_token INTEGER NOT NULL,
  reserved_nano_usd INTEGER NOT NULL CHECK(reserved_nano_usd > 0),
  actual_nano_usd INTEGER CHECK(actual_nano_usd >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX ai_budget_reservations_date ON ai_budget_reservations(usage_date);
-- 運営変更は単一INSERTとトリガーで設定・監査を原子的に記録する。
CREATE TABLE ai_budget_operations (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL CHECK(command IN ('control','price','household-limit','reconcile')),
  actor TEXT NOT NULL CHECK(length(trim(actor))>0),
  reason TEXT NOT NULL CHECK(length(trim(reason))>0),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  created_at TEXT NOT NULL
);
CREATE TRIGGER ai_budget_apply_operation AFTER INSERT ON ai_budget_operations
BEGIN
  UPDATE ai_budget_control SET enabled=json_extract(NEW.payload,'$.enabled'),
    daily_limit_nano_usd=json_extract(NEW.payload,'$.dailyLimitNanoUsd')
    WHERE id=1 AND NEW.command='control';
  INSERT INTO ai_model_prices(model,input_nano_usd_per_token,output_nano_usd_per_token)
    SELECT json_extract(NEW.payload,'$.model'),json_extract(NEW.payload,'$.inputNanoUsdPerToken'),json_extract(NEW.payload,'$.outputNanoUsdPerToken')
    WHERE NEW.command='price'
    ON CONFLICT(model) DO UPDATE SET input_nano_usd_per_token=excluded.input_nano_usd_per_token,
      output_nano_usd_per_token=excluded.output_nano_usd_per_token;
  INSERT INTO ai_household_limits(household_id,daily_limit)
    SELECT json_extract(NEW.payload,'$.householdId'),json_extract(NEW.payload,'$.dailyLimit')
    WHERE NEW.command='household-limit'
    ON CONFLICT(household_id) DO UPDATE SET daily_limit=excluded.daily_limit;
  SELECT (CASE WHEN NEW.command='reconcile' AND NOT EXISTS(
    SELECT 1 FROM ai_budget_reservations WHERE id=json_extract(NEW.payload,'$.reservationId') AND actual_nano_usd IS NULL
      AND json_type(NEW.payload,'$.confirmedActualNanoUsd')='integer'
      AND json_extract(NEW.payload,'$.confirmedActualNanoUsd') BETWEEN 0 AND reserved_nano_usd)
    THEN RAISE(ABORT,'AI_RECONCILIATION_INVALID') END);
  UPDATE ai_budget_reservations SET actual_nano_usd=json_extract(NEW.payload,'$.confirmedActualNanoUsd')
    WHERE NEW.command='reconcile' AND id=json_extract(NEW.payload,'$.reservationId') AND actual_nano_usd IS NULL;
END;

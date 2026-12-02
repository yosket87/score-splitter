'use server'

import {
  acquireDiagnosisLease,
  createDiagnosisBudgetHooks,
  getDiagnosisContext,
  getSavedDiagnosis,
  releaseDiagnosisLease,
  saveDiagnosis,
  saveExpenseCategories,
} from '@/lib/api/ai-diagnosis'
import { ApiError } from '@/lib/api/client'
import { isValidMonth } from '@/lib/helpers/format'
import { requireHouseholdContext, type HouseholdContext } from '@/lib/household-context'
import type {
  AiDiagnosisView,
  DiagnosisSnapshot,
} from '@/features/ai-diagnosis/domain'
import {
  createAiDiagnosisProvider,
  type AiDiagnosisProvider,
} from '@/features/ai-diagnosis/provider'
import {
  createAiDiagnosisService,
  NoActualExpensesError,
  SOURCE_REVISION_CONFLICT_MESSAGE,
  SourceRevisionConflictError,
  type AiDiagnosisRepository,
  type AiDiagnosisService,
} from '@/features/ai-diagnosis/service'
import type { ActionResult } from '@/types'
import { observeDiagnosisStep, type DiagnosisStage } from '@/features/ai-diagnosis/diagnostics'

type GenerateAiDiagnosisResult = ActionResult<AiDiagnosisView> & {
  errorCode?: 'source_revision_conflict'
}

export async function loadAiDiagnosis(
  month: string
): Promise<ActionResult<DiagnosisSnapshot>> {
  const context = await requireHouseholdContext()
  if (!isValidMonth(month)) {
    return { success: false, error: '月の形式が不正です' }
  }

  try {
    const diagnosis = await observeDiagnosisStep('load', () => createRequestService(context).load(month))
    return { success: true, data: diagnosis }
  } catch {
    console.error('AI診断取得エラー')
    return { success: false, error: 'AI診断に失敗しました' }
  }
}

export async function generateAiDiagnosis(
  month: string
): Promise<GenerateAiDiagnosisResult> {
  const context = await requireHouseholdContext()
  if (!isValidMonth(month)) {
    return { success: false, error: '月の形式が不正です' }
  }

  try {
    const diagnosis = await observeDiagnosisStep('generate', () => createRequestService(context).run(month))
    return { success: true, data: diagnosis }
  } catch (error) {
    console.error('AI診断生成エラー')
    if (
      error instanceof SourceRevisionConflictError ||
      (error instanceof ApiError &&
        error.status === 409 &&
        error.message === SOURCE_REVISION_CONFLICT_MESSAGE)
    ) {
      return {
        success: false,
        error: '家計データが更新されました。最新データで再診断してください',
        errorCode: 'source_revision_conflict',
      }
    }
    if (error instanceof ApiError && error.status === 409) {
      return { success: false, error: '診断を実行中です' }
    }
    if (error instanceof ApiError && error.status === 429) {
      return {
        success: false,
        error: 'しばらく待ってから再診断してください',
      }
    }
    if (error instanceof NoActualExpensesError) {
      return {
        success: false,
        error: '診断できる支出データがありません',
      }
    }
    return { success: false, error: 'AI診断に失敗しました' }
  }
}

function createRequestService(context: HouseholdContext): AiDiagnosisService {
  const requestId = crypto.randomUUID()
  return createAiDiagnosisService({
    repository: createRepository(context, requestId),
    provider: createLazyProvider(),
    providerForRun: (runToken) => createLazyProvider(context, runToken, requestId),
    randomUUID: () => crypto.randomUUID(),
    logReleaseError: () => {
      console.error('AI診断リース解放エラー')
    },
  })
}

function createLazyProvider(context?: HouseholdContext, runToken?: string, requestId?: string): AiDiagnosisProvider {
  let provider: AiDiagnosisProvider | undefined
  const getProvider = (): AiDiagnosisProvider => {
    provider ??= createAiDiagnosisProvider(context && runToken ? createDiagnosisBudgetHooks(context, runToken) : undefined)
    return provider
  }

  return {
    classifyLabels: (labels) => observeDiagnosisStep('classify', () => getProvider().classifyLabels(labels), context && requestId ? { householdId: context.householdId, requestId } : undefined),
    generateNarrative: (input) => observeDiagnosisStep('narrative', () => getProvider().generateNarrative(input), context && requestId ? { householdId: context.householdId, requestId } : undefined),
  }
}

function createRepository(context: HouseholdContext, requestId: string): AiDiagnosisRepository {
  const observe = <T>(stage: DiagnosisStage, operation: () => Promise<T>) =>
    observeDiagnosisStep(stage, operation, { householdId: context.householdId, requestId })
  return {
    getContext: (month) => observe('context', () => getDiagnosisContext(context, month)),
    getSavedDiagnosis: (month) => observe('saved_result', () => getSavedDiagnosis(context, month)),
    acquireLease: (month, token) => observe('acquire_lease', () => acquireDiagnosisLease(context, month, token)),
    saveCategories: (month, token, assignments) => observe('save_categories', () => saveExpenseCategories(context, month, token, assignments)),
    saveDiagnosis: (month, input) => observe('save_result', () => saveDiagnosis(context, month, input)),
    releaseLease: (month, token) => observe('release_lease', () => releaseDiagnosisLease(context, month, token)),
  }
}

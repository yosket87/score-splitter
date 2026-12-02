import type { Env, Runtime } from './d1'

export interface WorkerRouteContext {
  request: Request
  env: Env
  runtime: Runtime
  url: URL
  parts: string[]
}

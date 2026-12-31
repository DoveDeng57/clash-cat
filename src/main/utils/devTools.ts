import { app } from 'electron'

export function isDevToolsPermitted(isPackaged: boolean, allowEnv: string | undefined): boolean {
  return !isPackaged || allowEnv === '1'
}

export function assertDevToolsAllowed(feature: string): void {
  if (!isDevToolsPermitted(app.isPackaged, process.env['CLASH_ALLOW_DEVTOOLS'])) {
    throw new Error(`${feature} is disabled in production builds`)
  }
}

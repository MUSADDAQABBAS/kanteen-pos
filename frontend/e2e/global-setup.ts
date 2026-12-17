import { execSync } from 'node:child_process'

const SETUP = process.env.E2E_SETUP_CMD
  ?? (process.platform === 'win32'
    ? '..\\backend\\.venv\\Scripts\\python ..\\backend\\manage.py e2e_setup'
    : 'docker compose exec -T backend python manage.py e2e_setup')

/** Reset the test outlet (closes open test shifts). Called before the run and before each test. */
export function resetTestData(): void {
  execSync(SETUP, { stdio: 'pipe', cwd: process.cwd() })
}

export default function globalSetup(): void {
  resetTestData()
}

// Module "delivery": auto-update (updater.ts) and the setup assistant (setup.ts). Called once at start, after the database is open.
import { settings } from '../db'
import { startSetup } from './setup'
import { startUpdater } from './updater'

export function startDelivery(): void {
  // First start: the window shows the setup assistant while this is false (App.tsx).
  if (settings.get('onboardingDone') === undefined) settings.set('onboardingDone', false)
  startSetup()
  startUpdater()
}

/** Loaded only in the phone demo build (VITE_DEMO_STANDALONE=1); production builds never include it. */
// @ts-ignore -- plain JS module shared with the backend tests
import { installDemoFetch } from "../../backend-core/src/dealerPortal/dev/browserDemoApi.mjs";

export function startDemo(): { reset: () => void } {
  return installDemoFetch(window);
}

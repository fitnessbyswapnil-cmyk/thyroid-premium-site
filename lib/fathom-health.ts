/**
 * lib/fathom-health.ts — is the Fathom pipeline alive? Anything that would
 * tell a woman she missed her call asks this first, so a broken pipeline can
 * never send "we missed you" to someone who attended.
 *
 * Placeholder until the A1 work lands: always false, so nothing that depends
 * on it sends.
 */
export async function fathomHealthy(_now: number): Promise<boolean> {
  return false;
}

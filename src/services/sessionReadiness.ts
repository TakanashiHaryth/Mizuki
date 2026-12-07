/** QR pairing in Baileys 6 may leave registered=false despite a signed account. */
export function isPairedSession(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const credentials = value as {
    registered?: boolean;
    me?: { id?: unknown };
    account?: { accountSignature?: unknown };
  };
  return credentials.registered === true || (
    typeof credentials.me?.id === 'string' &&
    credentials.me.id.endsWith('@s.whatsapp.net') &&
    Boolean(credentials.account?.accountSignature)
  );
}

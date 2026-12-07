/** Central WhatsApp identity helpers for phone JIDs and modern LID-addressed groups. */

import { areJidsSameUser, GroupParticipant, WASocket } from '@whiskeysockets/baileys';

export function jidsMatch(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  try {
    return areJidsSameUser(left, right);
  } catch {
    return false;
  }
}

export function participantJids(participant: GroupParticipant): string[] {
  return [participant.id, participant.jid, participant.lid]
    .filter((jid): jid is string => Boolean(jid));
}

export function participantMatches(
  participant: GroupParticipant,
  targets: Array<string | null | undefined>
): boolean {
  return participantJids(participant).some((candidate) =>
    targets.some((target) => jidsMatch(candidate, target))
  );
}

export function findParticipant(
  participants: GroupParticipant[],
  target: string
): GroupParticipant | undefined {
  return participants.find((participant) => participantMatches(participant, [target]));
}

/** Prefer a phone-number JID for storage/display when Baileys provides one. */
export function canonicalParticipantJid(participant: GroupParticipant): string {
  return participant.jid || participant.id || participant.lid || '';
}

export function isBotJid(sock: WASocket, target: string): boolean {
  const bot = sock.user;
  return [bot?.id, bot?.jid, bot?.lid].some((jid) => jidsMatch(jid, target));
}

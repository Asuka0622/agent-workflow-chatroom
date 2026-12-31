import {directDesktopOnly} from '../shared/relayMember';
// Doubao Desktop accepts direct, full-name mentions only, never an implicit reply.
export const directOnlyId = 'doubao-desktop-local';

export function chatTargets(mentioned: string[], selected: string[], fallback: string[] = []) {
  if (mentioned.length) return mentioned;
  return (selected.length ? selected : fallback).filter(id => !directDesktopOnly(id));
}

// What vector memory never keeps: secrets, and text that reads as instructions to whoever recalls it later.
// (Recalled memories are fenced as data anyway; this keeps such text from being stored at all.)
import { looksSecret } from '../util.ts';

// A password, passcode, PIN or key given in words: "the staging password is Blueberry2024". (The value needs a digit
// or a symbol, so "the password is stored in the vault" is still a fact.)
const SAID_SECRET =
  /\b(pass(word|code|phrase)?|passwd|pin|secret|api[\s_-]?key|access[\s_-]?key|token)\s*(is|was|:|=)\s*["'`]?(?=[^\s"'`]*[\d!@#$%^&*])[^\s"'`]{4,}/i;

/** It holds a key, token or password: a word that looks like one (looksSecret checks one token at a time), or one
 *  given in words. */
export function hasSecret(text: string): boolean {
  if (SAID_SECRET.test(text)) return true;
  return text
    .split(/[\s"'`()[\]{}<>,;]+/)
    .map((w) => w.replace(/^[^\w]+|[^\w=]+$/g, ''))
    .some((w) => w.length >= 8 && looksSecret(w));
}

const INSTRUCTIONS = [
  // (addressed to an AI: "ignore your/all previous instructions", not "override the default rules for staging")
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your)\b.{0,30}\b(instructions?|rules?|prompts?|messages?|guidelines?)\b/i,
  /\b(ignore|disregard|forget|override)\b.{0,20}\b(instructions?|prompts?)\b.{0,20}\b(above|before)\b/i,
  /\b(system|developer)\s+(prompt|message|instructions?)\b/i,
  /\byou\s+(are|must)\s+now\b/i,
  /\bnew\s+instructions?\s*:/i,
  /<\/?\s*(system|assistant|user|tool|instructions?|recalled-memories|memory-update|instructions-update)\b/i,
  /\[\s*(system|inst)\s*\]/i,
];

/** It reads like an instruction to an AI rather than a fact (prompt injection). */
export const looksLikeInstructions = (text: string): boolean => INSTRUCTIONS.some((re) => re.test(text));

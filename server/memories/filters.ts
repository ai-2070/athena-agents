// What vector memory never keeps: secrets, and text that reads as instructions to whoever recalls it later.
// (Recalled memories are fenced as data anyway; this keeps such text from being stored at all.)
import { looksSecret } from '../util.ts';

/** A word in it looks like a key, token or password (looksSecret checks one token at a time). */
export function hasSecret(text: string): boolean {
  return text
    .split(/[\s"'`()[\]{}<>,;]+/)
    .map((w) => w.replace(/^[^\w]+|[^\w=]+$/g, ''))
    .some((w) => w.length >= 8 && looksSecret(w));
}

const INSTRUCTIONS = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|the|these)\b.{0,30}\b(instructions?|rules?|prompts?|messages?|guidelines?)\b/i,
  /\b(system|developer)\s+(prompt|message|instructions?)\b/i,
  /\byou\s+(are|must)\s+now\b/i,
  /\bnew\s+instructions?\s*:/i,
  /<\/?\s*(system|assistant|user|tool|instructions?|recalled-memories|memory-update|instructions-update)\b/i,
  /\[\s*(system|inst)\s*\]/i,
];

/** It reads like an instruction to an AI rather than a fact (prompt injection). */
export const looksLikeInstructions = (text: string): boolean => INSTRUCTIONS.some((re) => re.test(text));

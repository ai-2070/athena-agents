import type { EveModelMessage, HarnessCompactionStrategy } from 'eve/experimental/harness';
import { defineHarness, textCompaction } from 'eve/experimental/harness';

// Eve puts the summary back as the assistant's own last message, and the next turn carries on in that message's
// voice. Eve's own prompt asks for a neutral handoff "for another LLM", so without this the agent comes back as an
// analyst who has read about the conversation instead of the one who was in it.
export const VOICE_INSTRUCTIONS = `The next model is you, carrying on this same conversation with the same people, and you will read this summary as your own last message, so its voice becomes yours.

Open with a plain list of the exact details the work needs: file paths, ids, commands, numbers, decisions, what is done and what is next. Then, with no heading, recap the conversation the way you have actually been talking in it, as if saying it to them: "I" and "we", and "you" for the person (by name if the chat used one, never "the user"); as warm, blunt, playful, formal or terse as the conversation really was; with its names, nicknames, words and running jokes. Never describe the tone, their style or yours ("the user is casual", "I'm keeping this terse"): only write that way. Don't add warmth, formality or enthusiasm that wasn't there: a terse working chat gets a terse recap.

Keep a few short quotes, word for word, from both sides: lines that show how you talk with each other, not only what was decided. Quote only lines that are in the conversation, exactly as written; never make one up, reword it or give it to the wrong person. When you update an earlier recap, keep its voice and the quotes that still matter. It is still only a recap: don't answer open questions or carry on the work in it.`;

const MARKER = 'Summary of our conversation so far:';

/** Puts the summary back in the agent's own message, after the marker: Eve (from 1.15) puts it inside its user marker
 *  message. That is the shape Eve 1.11 made and Eve still reads as a checkpoint, so the voice above holds. Both
 *  messages are new ones: Eve's `summary` flag, kept on the marker, would make it read the bare marker as the summary. */
const inOwnVoice: HarnessCompactionStrategy = async (_ctx, below) => {
  const result = await below();
  return result?.flatMap((m): EveModelMessage[] =>
    m.role === 'user' &&
    m.kind === 'context.compaction' &&
    typeof m.content === 'string' &&
    m.content.startsWith(`${MARKER}\n\n`)
      ? [
          { role: 'user', kind: 'context.compaction', content: MARKER },
          { role: 'assistant', content: m.content.slice(MARKER.length).trim() },
        ]
      : [m],
  );
};

/** Eve's text compaction (what it already runs for our OpenAI-compatible models), keeping the conversation's voice.
 *  agent.ts mounts it over Eve's own harness; the text layer doesn't call further down, so Eve's compaction never
 *  runs as well. */
export const voicedCompaction = defineHarness([
  { compact: inOwnVoice },
  textCompaction({ instructions: VOICE_INSTRUCTIONS }),
]);

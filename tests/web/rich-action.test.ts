// What a button in a Rich answer sends back: its label, the form, and what the button carries.
import { describe, expect, it } from 'vitest';
import { BuiltinActionType } from '@openuidev/react-lang';
import { actionMessage, richThemes } from '../../web/chat/rich.tsx';

describe('actionMessage()', () => {
  it('two buttons with the same label send different messages by what they carry', () => {
    const a = actionMessage({
      type: BuiltinActionType.ContinueConversation,
      params: { context: { plan: 'A' } },
      humanFriendlyMessage: 'Pick this',
    });
    const b = actionMessage({
      type: BuiltinActionType.ContinueConversation,
      params: { context: { plan: 'B' } },
      humanFriendlyMessage: 'Pick this',
    });
    expect(a).toBe('Pick this\n\n(context: {"plan":"A"})');
    expect(a).not.toBe(b);
    expect(
      actionMessage({
        type: BuiltinActionType.ContinueConversation,
        params: { context: 'row 3' },
        humanFriendlyMessage: 'Open',
      }),
    ).toBe('Open\n\n(context: row 3)');
  });

  it('the form and no context as before; other actions send nothing', () => {
    expect(
      actionMessage({
        type: BuiltinActionType.ContinueConversation,
        params: {},
        humanFriendlyMessage: 'Go',
        formState: { name: 'x' },
      }),
    ).toBe('Go\n\n(form: {"name":"x"})');
    expect(actionMessage({ type: BuiltinActionType.ContinueConversation, params: {}, humanFriendlyMessage: '' })).toBe(
      'Continue',
    );
    expect(
      actionMessage({ type: BuiltinActionType.OpenUrl, params: { url: 'https://x' }, humanFriendlyMessage: 'Open' }),
    ).toBeNull();
  });
});

describe('the look of a Rich answer', () => {
  // (made from OpenUI's own list of fonts: a new version that spells them another way would bring its Inter back)
  it("takes the chat's fonts, the app's corners and the temple's paint", () => {
    for (const theme of [richThemes.light, richThemes.dark]) {
      expect(theme.textBodyDefault).toBe('400 14px/1.5 var(--font-chat)');
      expect(theme.textLabelSmHeavy).toBe('600 12px/1.25 var(--font-sans)');
      expect(theme.textCodeSm).toBe('400 12px/1.5 var(--font-mono)');
      expect(theme.radius9xl).toBe('var(--radius-box)');
      expect(theme.defaultChartPalette).toHaveLength(6);
    }
    expect(richThemes.light.defaultChartPalette).not.toEqual(richThemes.dark.defaultChartPalette);
  });
});

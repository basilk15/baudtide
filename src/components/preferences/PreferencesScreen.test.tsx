// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { defaultPreferences, type BaudTidePreferences } from '../../lib/preferences/preferences';
import { PreferencesScreen } from './PreferencesScreen';

it('previews themes without losing serial edits or saving before confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const preferences = defaultPreferences();
  const save = vi.fn(async (draft: BaudTidePreferences) => draft);
  function Screen() {
    const [theme, setTheme] = useState(preferences.appearance.theme);
    return <PreferencesScreen preferences={preferences} nativeEnabled={false}
      theme={theme} onThemePreview={setTheme} onSave={save} onChooseLogDirectory={async () => null} />;
  }
  try {
    await act(async () => root.render(<Screen />));
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    const themes = host.querySelectorAll<HTMLButtonElement>('[aria-label="Application theme"] button');
    expect([...themes].map(button => button.textContent?.trim())).toEqual(['Dark', 'Light', 'Sage']);
    for (const theme of themes) {
      await act(async () => theme.click());
      expect(theme.getAttribute('aria-pressed')).toBe('true');
    }
    expect(save).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.sd-settings-actions .sd-primary-button')!.click());
    expect(save).toHaveBeenCalledWith({
      ...preferences,
      appearance: { theme: 'sage' },
      serial: { ...preferences.serial, showTimestamps: !preferences.serial.showTimestamps },
    });
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Preferences saved');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

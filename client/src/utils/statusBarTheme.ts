import { Capacitor } from '@capacitor/core';

declare global {
  interface Window {
    AndroidSystemBar?: {
      setColor?: (hexColor: string, lightIconsOnDarkBg: boolean) => void;
    };
  }
}

const GRADIENT_HEX_MAP: Array<[RegExp, string]> = [
  [/emerald|green-6|green-7|green-5/, '#059669'],
  [/teal|cyan/, '#0D9488'],
  [/orange|amber/, '#EA580C'],
  [/pink|rose/, '#DB2777'],
  [/purple|violet|fuchsia/, '#7C3AED'],
  [/red/, '#DC2626'],
  [/blue-6|blue-7|indigo-6|indigo-7|#1A237E|#303F9F/, '#1A237E'],
  [/#283593/, '#283593'],
];

/**
 * Extracts a matching status bar hex color from a Tailwind gradient class string.
 */
export function resolveColorFromGradient(gradientClass?: string): string {
  if (!gradientClass) return '#1A237E';
  const hexMatch = gradientClass.match(/#[0-9a-fA-F]{6}/);
  if (hexMatch) return hexMatch[0];
  for (const [pattern, hex] of GRADIENT_HEX_MAP) {
    if (pattern.test(gradientClass)) return hex;
  }
  return '#1A237E';
}

/**
 * Dynamically syncs Android 15/16 system bar color & icon contrast with the active screen header.
 */
export function setAppStatusBar(hexColor: string, isLightBackground = false): void {
  try {
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', hexColor);
    }

    if (!Capacitor.isNativePlatform()) return;

    if (Capacitor.getPlatform() === 'android') {
      window.AndroidSystemBar?.setColor?.(hexColor, !isLightBackground);
    }

    import('@capacitor/status-bar')
      .then(({ StatusBar, Style }) => {
        StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
        StatusBar.setBackgroundColor({ color: hexColor }).catch(() => {});
        StatusBar.setStyle({ style: isLightBackground ? Style.Light : Style.Dark }).catch(() => {});
      })
      .catch(() => {});
  } catch {
    // Ignore status bar sync errors on unsupported environments
  }
}

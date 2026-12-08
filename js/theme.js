/**
 * 主题切换模块（自动适配 prefers-color-scheme，并支持手动切换自动/浅色/深色）
 */

const THEME_STORAGE_KEY = 'promptslim_theme_mode';
const THEME_MODES = ['auto', 'light', 'dark'];
const THEME_LABELS = {
  auto: '主题：跟随系统',
  light: '主题：浅色',
  dark: '主题：深色',
};

/**
 * 读取本地存储的主题偏好
 * @returns {'auto'|'light'|'dark'}
 */
export function getSavedThemeMode() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_MODES.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * 获取当前实际生效的颜色模式（供图表渲染等读取）
 * @returns {'light'|'dark'}
 */
export function getEffectiveTheme() {
  const mode = getSavedThemeMode();
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

/**
 * 应用主题并通知监听者
 * @param {'auto'|'light'|'dark'} mode
 */
export function applyThemeMode(mode) {
  const validMode = THEME_MODES.includes(mode) ? mode : 'auto';
  const root = document.documentElement;
  if (validMode === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', validMode);
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, validMode);
  } catch {
    // 无痕或禁用存储环境下忽略错误
  }

  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.textContent = THEME_LABELS[validMode];
    btn.setAttribute('data-theme-mode', validMode);
  }

  window.dispatchEvent(
    new CustomEvent('promptslim:themechange', {
      detail: { mode: validMode, effective: getEffectiveTheme() },
    }),
  );
}

/**
 * 初始化页面导航栏中的主题切换按钮与系统配色监听
 */
export function initThemeToggle() {
  applyThemeMode(getSavedThemeMode());

  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      const current = getSavedThemeMode();
      const next = THEME_MODES[(THEME_MODES.indexOf(current) + 1) % THEME_MODES.length];
      applyThemeMode(next);
    });
  }

  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (getSavedThemeMode() === 'auto') {
        applyThemeMode('auto');
      }
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onSystemChange);
    }
  }
}

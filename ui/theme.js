(function () {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let saved;
  try { saved = localStorage.getItem('workbench-theme'); } catch {}
  function apply(theme) {
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById('theme-toggle');
    if (button) {
      const label = theme === 'dark' ? '切换到日间模式' : '切换到夜间模式';
      button.textContent = label;
      button.setAttribute('aria-label', label);
    }
    window.dispatchEvent(new Event('workbench-theme-change'));
  }
  apply(['light', 'dark'].includes(saved) ? saved : media.matches ? 'dark' : 'light');
  media.addEventListener('change', event => {
    if (!saved) apply(event.matches ? 'dark' : 'light');
  });
  document.addEventListener('DOMContentLoaded', () => {
    apply(document.documentElement.dataset.theme);
    document.getElementById('theme-toggle').onclick = () => {
      saved = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('workbench-theme', saved); } catch {}
      apply(saved);
    };
  });
})();

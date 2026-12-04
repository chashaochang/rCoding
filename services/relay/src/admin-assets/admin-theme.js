// 在样式加载前同步解析主题，避免深色模式首帧闪白；与 Console 一样支持 系统 / 浅色 / 深色。
(function () {
  var KEY = 'rcodingRelayTheme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function mode() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch (error) {
      return 'system';
    }
  }

  function apply() {
    var current = mode();
    var resolved = current === 'system' ? (media && media.matches ? 'dark' : 'light') : current;
    root.setAttribute('data-theme-mode', current);
    root.setAttribute('data-resolved-theme', resolved);
    var button = document.getElementById('theme-toggle');
    if (button) {
      var labels = { system: '跟随系统', light: '浅色', dark: '深色' };
      button.title = '主题：' + labels[current];
      button.querySelectorAll('[data-theme-icon]').forEach(function (icon) {
        icon.hidden = icon.getAttribute('data-theme-icon') !== current;
      });
    }
  }

  window.relayTheme = {
    apply: apply,
    cycle: function () {
      var next = { system: 'light', light: 'dark', dark: 'system' }[mode()];
      try { localStorage.setItem(KEY, next); } catch (error) { /* 隐私模式下只在当前页生效 */ }
      apply();
    },
  };
  apply();
  if (media && media.addEventListener) {
    media.addEventListener('change', apply);
  }
  document.addEventListener('DOMContentLoaded', apply);
})();

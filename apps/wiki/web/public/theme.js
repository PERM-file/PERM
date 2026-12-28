// Apply the saved theme before first paint, so night mode never flashes white.
try {
  if (localStorage.getItem('theme') === 'night') {
    document.documentElement.dataset.theme = 'night';
    document.querySelector('meta[name=theme-color]').content = '#0b0b0b';
  }
} catch (e) {}

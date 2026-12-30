// Сайт світлий. Темним він стає, лише якщо людина сама натиснула кнопку теми.
(() => {
  let saved; try { saved = localStorage.getItem('site-theme'); } catch {}
  document.documentElement.dataset.theme = saved === 'dark' ? 'dark' : 'light';
})();

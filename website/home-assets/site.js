const menuButton = document.querySelector('#menu-toggle');
const header = menuButton.closest('.mast-inner');
const navigation = document.querySelector('#main-nav');

function setMenu(open) {
  header.classList.toggle('nav-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
}

header.classList.add('nav-ready');
menuButton.hidden = false;
menuButton.addEventListener('click', () => setMenu(!header.classList.contains('nav-open')));
navigation.addEventListener('click', (event) => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && header.classList.contains('nav-open')) {
    setMenu(false);
    menuButton.focus();
  }
});
window.matchMedia('(max-width: 760px)').addEventListener('change', () => setMenu(false));

const filters = document.querySelector('.filters');
const filterButtons = filters.querySelectorAll('button');
const cards = document.querySelectorAll('#model-list [data-kinds]');
filters.hidden = false;
filters.addEventListener('click', (event) => {
  const selected = event.target.closest('button');
  if (!selected) return;
  const kind = selected.dataset.filter;
  let visible = 0;
  for (const card of cards) {
    card.hidden = kind !== 'all' && !card.dataset.kinds.split(' ').includes(kind);
    if (!card.hidden) visible++;
  }
  for (const button of filterButtons) button.setAttribute('aria-pressed', String(button === selected));
  document.querySelector('#filter-status').textContent = `${selected.textContent}：显示 ${visible} 项`;
});

const status = document.querySelector('#copy-status');
let statusTimer;
for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent);
      status.textContent = source.id === 'base-url' ? '已复制 API 地址' : '已复制命令';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(source);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = '已选中文本，请手动复制';
    }
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status.textContent = ''; }, 3200);
  });
}

// Dashboard menu (owner 2026-12-02): groups fold, so a page link may be hidden inside a closed group.
// dashNav(p, text) opens the link's group first (like a person would), then clicks the link.
async function dashNav(p, text) {
  const link = p.locator('#dash-nav .dash-link', { hasText: text }).first();
  await link.waitFor({ state: 'attached' });
  if (!(await link.isVisible())) {
    await link.evaluate(a => {
      const b = a.closest('.dash-group') && a.closest('.dash-group').querySelector('.dash-group-btn');
      if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
    });
  }
  await link.click();
}
module.exports = { dashNav };

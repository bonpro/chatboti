function initHeaderModule(ctx) {
  const toggleBtn = document.getElementById("mobile-nav-btn");
  const workspaceGrid = document.getElementById("workspace-grid");
  const drawerSidebar = document.getElementById("menu-drawer-sidebar");

  function setDrawerOpen(open) {
    toggleBtn?.classList.toggle("rotated", open);
    toggleBtn?.setAttribute("aria-expanded", String(open));
    workspaceGrid?.classList.toggle("sidebar-collapsed", !open);
    drawerSidebar?.classList.toggle("collapsed", !open);
  }

  toggleBtn?.addEventListener("click", () => {
    const isOpen = toggleBtn.getAttribute("aria-expanded") === "true";
    setDrawerOpen(!isOpen);
  });

  document.querySelectorAll(".nav-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".nav-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      ctx.onSelectTab(pill.dataset.tab);
    });
  });

  document.getElementById("logout-btn")?.addEventListener("click", () => {
    setDrawerOpen(false);
    ctx.onLogout();
  });

  return { setDrawerOpen };
}
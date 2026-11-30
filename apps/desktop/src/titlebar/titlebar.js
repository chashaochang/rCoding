const menuButton = document.querySelector("#titlebarMenuButton");
const platform = String(window.rcodexTitlebar.platform || "");

if (platform) {
  document.documentElement.dataset.platform = platform;
}

menuButton.addEventListener("click", () => {
  window.rcodexTitlebar.toggleMenu();
});

const menuButton = document.querySelector("#titlebarMenuButton");
const platform = String(window.rcodingTitlebar.platform || "");

if (platform) {
  document.documentElement.dataset.platform = platform;
}

menuButton.addEventListener("click", () => {
  window.rcodingTitlebar.toggleMenu();
});

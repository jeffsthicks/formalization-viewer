(({path, revision}) => {
  const payload = document.getElementById("article-payload");
  if (!payload) return;

  const modules = new Map();
  for (const {declaration, module} of JSON.parse(payload.textContent).report.matches) {
    if (!modules.has(declaration)) modules.set(declaration, new Set());
    modules.get(declaration).add(module);
  }
  for (const name of document.querySelectorAll(".match > .declaration-name")) {
    const declaration = name.textContent;
    const owners = modules.get(declaration);
    if (owners?.size !== 1) continue;
    const [module] = owners;
    const link = document.createElement("a");
    link.className = "source-link";
    link.href = path + "?" + new URLSearchParams({ revision, module, declaration });
    link.textContent = "Open in Explorer";
    name.after(link);
  }
})

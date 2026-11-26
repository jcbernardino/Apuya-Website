// Mirrors the branch and product options in the IMS app. Historical source labels remain available in tables.
(() => {
  const branchKey = (name) => {
    const key = String(name || "").trim().replace(/[\s_]+/g, " ").toUpperCase();
    return key === "DAET (MAIN)" ? "DAET" : key;
  };
  const productKey = (name) => String(name || "").trim().replace(/\s+/g, " ").toUpperCase().replace(/^(\d+(?:\.\d+)?) ?KG$/, "$1KG");
  const branches = [
    ["DAET", "Daet"],
    ["SAN ROQUE", "San Roque"],
    ["ALAWIHAO", "Alawihao"],
    ["LABO", "Labo"],
    ["BASUD", "Basud"],
    ["SAN LORENZO RUIZ", "San Lorenzo Ruiz"],
    ["TALISAY", "Talisay"],
    ["MAGANG", "Magang"],
    ["PAMBUHAN", "Pambuhan"],
    ["MANGUISOC", "Manguisoc"],
    ["VINZONS", "Vinzons"],
    ["INC", "INC"],
    ["SAN_FELIPE", "San Felipe"],
    ["JPANG", "JPANG"],
    ["BATOBALANI", "Batobalani"],
    ["MERCEDES CENTRO", "Mercedes Centro"]
  ];
  const stockProducts = [
    ["T-PHNX", "T-PHNX"],
    ["PREMIUM", "PREMIUM"],
    ["T-GASUL", "T-GASUL"],
    ["TOWN GRIPO", "TOWN GRIPO"],
    ["T-SOLANE", "T-SOLANE"],
    ["PHNX GRIPO", "PHNX GRIPO"],
    ["PHNX SALPAK", "PHNX SALPAK"],
    ["FIESTA", "FIESTA"],
    ["5KG", "5 KG"],
    ["11KG", "11KG"],
    ["TOWNPO", "TOWNPO"],
    ["50KG", "50 KG"],
    ["MEDIUM", "MEDIUM"],
    ["2.7 KG", "2.7 KG"],
    ["DEFECTIVE", "DEFECTIVE"],
    ["PHNXPO", "PHNXPO"],
    ["PHNXPAK", "PHNXPAK"],
    ["PHNX 50", "PHNX 50"],
    ["ISLAND", "ISLAND"],
    ["ISLAND GAS", "ISLAND GAS"],
    ["REGASCO", "REGASCO"],
    ["SEAGAS", "SEAGAS"],
    ["PRYCEGAS", "PRYCEGAS"],
    ["ECOSAVERS", "ECOSAVERS"],
    ["PETRON", "PETRON"],
    ["SOLANE", "SOLANE"],
    ["MABUHAY GAS", "MABUHAY GAS"],
    ["BRENT/SUPERKALAN", "BRENT/SUPERKALAN"]
  ];
  const products = [
    ["T-PHNX", "T-PHNX"],
    ["PREMIUM", "PREMIUM"],
    ["T-GASUL", "T-GASUL"],
    ["TOWN GRIPO", "TOWN GRIPO"],
    ["T-SOLANE", "T-SOLANE"],
    ["PHNX GRIPO", "PHNX GRIPO"],
    ["PHNX SALPAK", "PHNX SALPAK"],
    ["FIESTA", "FIESTA"],
    ["5KG", "5 KG"],
    ["11KG", "11KG"],
    ["TOWNPO", "TOWNPO"],
    ["50KG", "50 KG"],
    ["MEDIUM", "MEDIUM"],
    ["2.7 KG", "2.7 KG"],
    ["DEFECTIVE", "DEFECTIVE"],
    ["PHNXPO", "PHNXPO"],
    ["PHNXPAK", "PHNXPAK"],
    ["PHNX 50", "PHNX 50"],
    ["ISLAND", "ISLAND"],
    ["ISLAND GAS", "ISLAND GAS"],
    ["REGASCO", "REGASCO"],
    ["SEAGAS", "SEAGAS"],
    ["PRYCEGAS", "PRYCEGAS"],
    ["ECOSAVERS", "ECOSAVERS"],
    ["PETRON", "PETRON"],
    ["SOLANE", "SOLANE"],
    ["MABUHAY GAS", "MABUHAY GAS"],
    ["BRENT/SUPERKALAN", "BRENT/SUPERKALAN"],
    ["MEDIUM SLR", "MEDIUM SLR"],
    ["2.75SG", "2.75SG"]
  ];
  const branchLabels = new Map(branches.map(([key, label]) => [branchKey(key), label]));
  const productLabels = new Map(products.map(([key, label]) => [productKey(key), label]));
  const branchLabel = (value) => branchLabels.get(branchKey(value)) || String(value || "").trim();
  const productLabel = (value) => productLabels.get(productKey(value)) || String(value || "").trim();
  const branchOptionLabel = (value) => branchKey(value) === "DAET" ? "Daet (Main)" : branchLabel(value);
  window.ApuyaImsCatalog = { branches, stockProducts, products, branchKey, productKey, branchLabel, productLabel, branchOptionLabel };
})();

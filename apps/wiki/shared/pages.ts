/** Pages of the package that are not articles: categories, portals and the package's own files. */
export const NOT_ARTICLES =
  /^(_|(Category|File|Portal|Template|Help|Wikipedia|Module|Draft|User|Talk|MediaWiki):)/;

export const titleOf = (page: string) => page.replaceAll('_', ' ');

/** Most of one order. 100 full pieces are about 39 MB in the browser and ten full blocks. */
export const MAX_ARTICLES = 100;
export const MAX_PIECES = 100;

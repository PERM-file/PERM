/** Pages of the package that are not articles: categories, portals and the package's own files. */
export const NOT_ARTICLES =
  /^(_|(Category|File|Portal|Template|Help|Wikipedia|Module|Draft|User|Talk|MediaWiki):)/;

export const titleOf = (page: string) => page.replaceAll('_', ' ');

/** Most of one payment. 100 full pieces are about 39 MB in the browser and ten full blocks. */
export const MAX_ARTICLES = 100;
export const MAX_PIECES = 100;

/** Most of one order. Above one payment, it is written in rounds that are paid from the pocket. */
export const MAX_ORDER_ARTICLES = 1_000;
export const MAX_ORDER_PIECES = 2_000;

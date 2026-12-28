/** Pages of the package that are not articles: categories, portals and the package's own files. */
export const NOT_ARTICLES =
  /^(_|(Category|File|Portal|Template|Help|Wikipedia|Module|Draft|User|Talk|MediaWiki):)/;

export const titleOf = (page: string) => page.replaceAll('_', ' ');

/** Most of one order: more would make the payment take hours to finish. */
export const MAX_ARTICLES = 25;
export const MAX_PIECES = 40;

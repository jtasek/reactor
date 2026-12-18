declare namespace StylesCssNamespace {
  export interface IStylesCss {
    account: string;
    actions: string;
    badge: string;
    browseControls: string;
    card: string;
    cardInfo: string;
    cardTitle: string;
    changeOutline: string;
    clearFilters: string;
    count: string;
    current: string;
    deletedLink: string;
    deletedName: string;
    documentList: string;
    empty: string;
    filterSummary: string;
    grid: string;
    header: string;
    heading: string;
    hidden: string;
    iconButton: string;
    layoutToggle: string;
    meta: string;
    more: string;
    nameButton: string;
    nameInput: string;
    navigation: string;
    panel: string;
    search: string;
    sort: string;
    subtitle: string;
    thumbnail: string;
    thumbnailEmpty: string;
    thumbnailSvg: string;
    toast: string;
    toastRegion: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

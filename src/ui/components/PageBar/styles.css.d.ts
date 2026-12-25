declare namespace StylesCssNamespace {
  export interface IStylesCss {
    action: string;
    actions: string;
    back: string;
    bar: string;
    history: string;
    identity: string;
    name: string;
    page: string;
    primary: string;
    saveStatus: string;
    separator: string;
    surface: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

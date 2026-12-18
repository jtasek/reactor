declare namespace StylesCssNamespace {
  export interface IStylesCss {
    accountLink: string;
    pill: string;
    presetActions: string;
    presets: string;
    statusBar: string;
    statusBarSlot: string;
    template: string;
    zoom: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

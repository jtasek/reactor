declare namespace StylesCssNamespace {
  export interface IStylesCss {
    commandBar: string;
    commandBarButton: string;
    commands: string;
    componentName: string;
    componentNavigation: string;
    container: string;
    delimiter: string;
    info: string;
    selection: string;
    shortcut: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

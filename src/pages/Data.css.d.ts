declare namespace DataCssNamespace {
  export interface IDataCss {
    page: string;
    saveStatus: string;
    surface: string;
  }
}

declare const DataCssModule: DataCssNamespace.IDataCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: DataCssNamespace.IDataCss;
};

export = DataCssModule;

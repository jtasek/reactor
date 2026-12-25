declare namespace DataCssNamespace {
  export interface IDataCss {
    board: string;
    page: string;
    saveStatus: string;
  }
}

declare const DataCssModule: DataCssNamespace.IDataCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: DataCssNamespace.IDataCss;
};

export = DataCssModule;

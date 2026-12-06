declare namespace PhoneNoticeCssNamespace {
  export interface IPhoneNoticeCss {
    actions: string;
    notice: string;
    page: string;
    picture: string;
  }
}

declare const PhoneNoticeCssModule: PhoneNoticeCssNamespace.IPhoneNoticeCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: PhoneNoticeCssNamespace.IPhoneNoticeCss;
};

export = PhoneNoticeCssModule;

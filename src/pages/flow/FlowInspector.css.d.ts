declare namespace FlowInspectorCssNamespace {
  export interface IFlowInspectorCss {
    choice: string;
    choices: string;
    detail: string;
    eventHelp: string;
    eventNote: string;
    eyebrow: string;
    footer: string;
    header: string;
    inspector: string;
    note: string;
    properties: string;
    property: string;
    searchLabel: string;
    status: string;
    targetSetting: string;
    task: string;
  }
}

declare const FlowInspectorCssModule: FlowInspectorCssNamespace.IFlowInspectorCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: FlowInspectorCssNamespace.IFlowInspectorCss;
};

export = FlowInspectorCssModule;

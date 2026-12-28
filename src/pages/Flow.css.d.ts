declare namespace FlowCssNamespace {
  export interface IFlowCss {
    addLabel: string;
    badge: string;
    board: string;
    check: string;
    checkCount: string;
    checkLabel: string;
    checkPanel: string;
    checkRoot: string;
    connections: string;
    dot: string;
    empty: string;
    fix: string;
    flow: string;
    group: string;
    groupMore: string;
    groupName: string;
    groupNote: string;
    handle: string;
    hidden: string;
    interactionCount: string;
    linkHit: string;
    list: string;
    live: string;
    map: string;
    more: string;
    name: string;
    noteDot: string;
    notice: string;
    ports: string;
    problem: string;
    screen: string;
    screenName: string;
    sentence: string;
    thumb: string;
    toolbar: string;
    trayLabel: string;
    workspace: string;
    world: string;
  }
}

declare const FlowCssModule: FlowCssNamespace.IFlowCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: FlowCssNamespace.IFlowCss;
};

export = FlowCssModule;

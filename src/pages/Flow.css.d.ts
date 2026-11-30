declare namespace FlowCssNamespace {
  export interface IFlowCss {
    badge: string;
    board: string;
    canvasLabel: string;
    check: string;
    checkCount: string;
    checkLabel: string;
    checkPanel: string;
    checkRoot: string;
    connections: string;
    documentName: string;
    dot: string;
    empty: string;
    fit: string;
    fix: string;
    flow: string;
    group: string;
    groupMore: string;
    groupName: string;
    groupNote: string;
    handle: string;
    hidden: string;
    history: string;
    interactionCount: string;
    linkHit: string;
    list: string;
    live: string;
    map: string;
    more: string;
    name: string;
    noteDot: string;
    notice: string;
    play: string;
    ports: string;
    problem: string;
    screen: string;
    screenName: string;
    sentence: string;
    summary: string;
    thumb: string;
    title: string;
    toolbar: string;
    workspace: string;
    world: string;
  }
}

declare const FlowCssModule: FlowCssNamespace.IFlowCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: FlowCssNamespace.IFlowCss;
};

export = FlowCssModule;

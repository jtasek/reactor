declare namespace StylesCssNamespace {
  export interface IStylesCss {
    addColumn: string;
    attention: string;
    autoLayout: string;
    card: string;
    cardAdd: string;
    cardField: string;
    cardHeader: string;
    checkbox: string;
    columnButton: string;
    condition: string;
    conditions: string;
    confirmation: string;
    count: string;
    dataView: string;
    destructive: string;
    dockedWorkspace: string;
    drawerHeader: string;
    emptyActions: string;
    emptyCard: string;
    emptyState: string;
    emptyWorkspace: string;
    explorerBody: string;
    field: string;
    fieldBackRow: string;
    fieldDetail: string;
    fieldLine: string;
    formActions: string;
    group: string;
    hint: string;
    iconButton: string;
    inline: string;
    inlineRename: string;
    issuesPill: string;
    links: string;
    listAction: string;
    listCount: string;
    listHeading: string;
    map: string;
    mapBackdrop: string;
    mapCanvas: string;
    mapSize: string;
    mapZoom: string;
    message: string;
    muted: string;
    newField: string;
    notices: string;
    optionsEditor: string;
    panelBody: string;
    plain: string;
    primary: string;
    records: string;
    "records-fade": string;
    recordsBar: string;
    recordsEntitySelect: string;
    requiredName: string;
    rowActions: string;
    rowNumber: string;
    rule: string;
    ruleForm: string;
    setting: string;
    stacked: string;
    stackedPanel: string;
    tabPanel: string;
    tableEmpty: string;
    tabs: string;
    tinted: string;
    treeField: string;
    treeItem: string;
    treeList: string;
    treeRow: string;
    treeSubheading: string;
    twisty: string;
    typeIcon: string;
    typeSelect: string;
    valueEditor: string;
    visuallyHidden: string;
    wide: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

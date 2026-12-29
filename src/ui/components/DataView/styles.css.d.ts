declare namespace StylesCssNamespace {
  export interface IStylesCss {
    attention: string;
    autoLayout: string;
    card: string;
    cardAdd: string;
    cardField: string;
    cardHeader: string;
    checkbox: string;
    closeDrawer: string;
    columnName: string;
    condition: string;
    conditions: string;
    confirmation: string;
    count: string;
    dataView: string;
    destructive: string;
    dockedWorkspace: string;
    drawer: string;
    drawerHeader: string;
    emptyCard: string;
    emptyState: string;
    emptyWorkspace: string;
    explorerBody: string;
    field: string;
    fieldDetail: string;
    fieldLine: string;
    formActions: string;
    group: string;
    hint: string;
    iconButton: string;
    inline: string;
    inlineRename: string;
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
    optionsEditor: string;
    panelBody: string;
    plain: string;
    primary: string;
    records: string;
    "records-fade": string;
    recordsBar: string;
    recordsEntitySelect: string;
    required: string;
    requiredName: string;
    rowActions: string;
    rowNumber: string;
    rule: string;
    ruleForm: string;
    setting: string;
    spacer: string;
    tabPanel: string;
    tableEmpty: string;
    tabs: string;
    tinted: string;
    tree: string;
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
    workArea: string;
  }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
  /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
  locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

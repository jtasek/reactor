declare namespace StylesCssNamespace {
    export interface IStylesCss {
        actionMenu: string;
        actions: string;
        back: string;
        compactPicker: string;
        defaultChoice: string;
        detail: string;
        editorFields: string;
        empty: string;
        fieldLabel: string;
        formActions: string;
        formField: string;
        iconButton: string;
        item: string;
        itemList: string;
        listCount: string;
        listHeading: string;
        metadata: string;
        modeEdit: string;
        modeName: string;
        modeValue: string;
        modeValues: string;
        note: string;
        newDimension: string;
        notice: string;
        packageContent: string;
        pageWorkspace: string;
        panelToolbar: string;
        previewPopover: string;
        primary: string;
        problem: string;
        resolution: string;
        row: string;
        rowHeader: string;
        search: string;
        section: string;
        sectionHeading: string;
        sidebar: string;
        swatch: string;
        tinted: string;
        toolbar: string;
        utilities: string;
        valueInput: string;
        variables: string;
        visuallyHidden: string;
        widthRule: string;
        workspace: string;
        workspacePanel: string;
    }
}

declare const StylesCssModule: StylesCssNamespace.IStylesCss & {
    /** WARNING: Only available when `css-loader` is used without `style-loader` or `mini-css-extract-plugin` */
    locals: StylesCssNamespace.IStylesCss;
};

export = StylesCssModule;

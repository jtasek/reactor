declare namespace StylesCssNamespace {
    export interface IStylesCss {
        actionMenu: string;
        actions: string;
        back: string;
        badge: string;
        bindingRow: string;
        compactPicker: string;
        defaultChoice: string;
        detail: string;
        detailInner: string;
        editorFields: string;
        empty: string;
        fieldLabel: string;
        formActions: string;
        formField: string;
        ghost: string;
        iconButton: string;
        item: string;
        itemList: string;
        listCount: string;
        listHeading: string;
        metadata: string;
        modeControl: string;
        modeEdit: string;
        modeList: string;
        modeName: string;
        modeValue: string;
        modeValues: string;
        newDimension: string;
        note: string;
        notice: string;
        packageContent: string;
        pageWorkspace: string;
        panelToolbar: string;
        previewPopover: string;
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
        titleField: string;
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

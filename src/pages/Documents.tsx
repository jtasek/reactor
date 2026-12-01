import React, { FC } from 'react';
import { DocumentList } from 'src/ui/components';
import { MoveDocuments } from 'src/ui/components/MoveDocuments';
import { IncompatibleDocuments } from 'src/ui/components/IncompatibleDocuments';

export const Documents: FC = () => (
    <div>
        <DocumentList />
        <MoveDocuments />
        <IncompatibleDocuments />
    </div>
);

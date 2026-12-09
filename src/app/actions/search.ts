import { ActionWithParam } from '../types';

export const search: ActionWithParam<string> = ({ state }, filter) => {
    state.session.filter = filter;
};

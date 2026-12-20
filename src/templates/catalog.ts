export const STARTER_TEMPLATES = [
    {
        id: 'list-detail',
        name: 'List / detail',
        description: 'Browse projects from sample data, open one and recover from an empty list.',
        contents: '3 pages · Sample data and an empty state'
    },
    {
        id: 'forms',
        name: 'Forms',
        description: 'Edit a request in a record form with a rule, or start a new one.',
        contents: '3 pages · Record form with a rule'
    },
    {
        id: 'sign-in',
        name: 'Sign-in',
        description: 'Try an email sign-in journey, check-email step and empty account.',
        contents: '3 pages · Includes an empty state'
    },
    {
        id: 'settings',
        name: 'Settings',
        description: 'Edit a profile, review a saved state and manage connections.',
        contents: '3 pages · Includes an empty state'
    },
    {
        id: 'checkout',
        name: 'Shopping checkout',
        description: 'Add a bottle to your cart, review shipping and place a demo order.',
        contents: '4 pages · No real payment'
    }
] as const;

export type StarterTemplateId = (typeof STARTER_TEMPLATES)[number]['id'];

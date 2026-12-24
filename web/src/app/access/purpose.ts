export type CodePurpose = 'access' | 'recovery';

export const codePaths = {
  access: {
    request: '/auth/code/request',
    redeem: '/auth/code/login',
    requestPage: '/login/code',
    redeemPage: '/code',
  },
  recovery: {
    request: '/auth/recovery/request',
    redeem: '/auth/recovery/verify',
    requestPage: '/recover',
    redeemPage: '/recover/code',
  },
} as const;

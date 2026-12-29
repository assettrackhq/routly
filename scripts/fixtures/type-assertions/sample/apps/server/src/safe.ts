export const kinds = ['a', 'b'] as const;

export const alias = { as: 'value' };

export class Holder {
  ready!: boolean;
}

export const negated = (flag: boolean) => !flag;

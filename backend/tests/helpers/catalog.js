import { Category } from '../../src/modules/assets/category.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { UNIT_STATUS } from '../../src/modules/assets/assets.constants.js';

let counter = 0;

export async function createCategoryDirect(overrides = {}) {
  counter += 1;
  return Category.create({ slug: `cat-${counter}`, name: `Category ${counter}`, maxResaleBps: 12000, ...overrides });
}

export async function createInstrumentDirect({ category, ...overrides } = {}) {
  counter += 1;
  const owningCategory = category ?? (await createCategoryDirect());
  return Instrument.create({
    code: `ITEM-${counter}`,
    name: `Item ${counter}`,
    categoryId: owningCategory._id,
    faceValuePaise: 200_000,
    ...overrides,
  });
}

export async function createUnitsDirect(instrument, owner, count, status = UNIT_STATUS.OWNED) {
  const docs = Array.from({ length: count }, () => {
    counter += 1;
    return {
      instrumentId: instrument._id,
      serialNumber: `${instrument.code}-T${counter}`,
      ownerId: owner._id,
      status,
    };
  });
  return AssetUnit.insertMany(docs);
}
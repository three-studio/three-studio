import { AssetImporter } from '../AssetImporter';
import { modelKind, type ModelSettings } from '../../kinds';

/**
 * What every model format shares: its kind and its folder. Each format says
 * which `format` variant its files start with.
 */
export abstract class ModelImporter extends AssetImporter<ModelSettings> {
  protected readonly definition = modelKind;
  readonly directory = 'models';
}

import sunrise from "@/assets/space/sunrise.webp";
import galaxy from "@/assets/space/galaxy.webp";
import aurora from "@/assets/space/aurora.webp";
import rings from "@/assets/space/rings.webp";

export const spaceImages = { sunrise, galaxy, aurora, rings };
export type SpaceScene = keyof typeof spaceImages;
export const spaceScenes = Object.keys(spaceImages) as SpaceScene[];

export function isSpaceScene(value: string): value is SpaceScene {
    return Object.hasOwn(spaceImages, value);
}

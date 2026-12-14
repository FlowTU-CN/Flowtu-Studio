import {selfHostedLibrary} from "@/opendaw-api/LibraryHost"

export const enum AssetLocation {OpenDAW, Local}

// A configured catalogue belongs to this installation. The third-party catalogue is optional.
export const defaultLibraryLocation = selfHostedLibrary ? AssetLocation.OpenDAW : AssetLocation.Local

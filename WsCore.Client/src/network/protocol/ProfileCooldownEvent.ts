import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class ProfileCooldownEvent {
    baseSeconds: number;
    nameWaitSeconds: number;
    nameNextSeconds: number;
    nameResetSeconds: number;
    avatarWaitSeconds: number;
    avatarNextSeconds: number;
    avatarResetSeconds: number;

    constructor() {
        this.baseSeconds = 0;
        this.nameWaitSeconds = 0;
        this.nameNextSeconds = 0;
        this.nameResetSeconds = 0;
        this.avatarWaitSeconds = 0;
        this.avatarNextSeconds = 0;
        this.avatarResetSeconds = 0;

    }

    static serialize(value: ProfileCooldownEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: ProfileCooldownEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(7);
        writer.writeFloat64(value.baseSeconds);
        writer.writeFloat64(value.nameWaitSeconds);
        writer.writeFloat64(value.nameNextSeconds);
        writer.writeFloat64(value.nameResetSeconds);
        writer.writeFloat64(value.avatarWaitSeconds);
        writer.writeFloat64(value.avatarNextSeconds);
        writer.writeFloat64(value.avatarResetSeconds);

    }

    static serializeArray(value: (ProfileCooldownEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (ProfileCooldownEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => ProfileCooldownEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): ProfileCooldownEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): ProfileCooldownEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new ProfileCooldownEvent();
        if (count == 7) {
            value.baseSeconds = reader.readFloat64();
            value.nameWaitSeconds = reader.readFloat64();
            value.nameNextSeconds = reader.readFloat64();
            value.nameResetSeconds = reader.readFloat64();
            value.avatarWaitSeconds = reader.readFloat64();
            value.avatarNextSeconds = reader.readFloat64();
            value.avatarResetSeconds = reader.readFloat64();

        }
        else if (count > 7) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.baseSeconds = reader.readFloat64(); if (count == 1) return value;
            value.nameWaitSeconds = reader.readFloat64(); if (count == 2) return value;
            value.nameNextSeconds = reader.readFloat64(); if (count == 3) return value;
            value.nameResetSeconds = reader.readFloat64(); if (count == 4) return value;
            value.avatarWaitSeconds = reader.readFloat64(); if (count == 5) return value;
            value.avatarNextSeconds = reader.readFloat64(); if (count == 6) return value;
            value.avatarResetSeconds = reader.readFloat64(); if (count == 7) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (ProfileCooldownEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (ProfileCooldownEvent | null)[] | null {
        return reader.readArray(reader => ProfileCooldownEvent.deserializeCore(reader));
    }
}

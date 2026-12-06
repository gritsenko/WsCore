import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class GameFrameEvent {
    gameId: string | null;
    data: Uint8Array | null;

    constructor() {
        this.gameId = null;
        this.data = null;

    }

    static serialize(value: GameFrameEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: GameFrameEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(2);
        writer.writeString(value.gameId);
        writer.writeUint8Array(value.data);

    }

    static serializeArray(value: (GameFrameEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (GameFrameEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => GameFrameEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): GameFrameEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): GameFrameEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new GameFrameEvent();
        if (count == 2) {
            value.gameId = reader.readString();
            value.data = reader.readUint8Array();

        }
        else if (count > 2) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.data = reader.readUint8Array(); if (count == 2) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (GameFrameEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (GameFrameEvent | null)[] | null {
        return reader.readArray(reader => GameFrameEvent.deserializeCore(reader));
    }
}

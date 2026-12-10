import type { Redis } from 'ioredis';
import {
	bufferToUint8Array,
	compress,
	decompress,
	deserialize,
	isCompressed,
	serialize,
	uint8ArrayToBuffer,
	uint8ArrayToString,
	withNamespace,
} from '../../utils/index.js';
import type { Bus, MessageHandler } from '../types/class.js';
import type { BusConfigRedis } from '../types/config.js';

export class BusRedis implements Bus {
	private pub: Redis;
	private sub: Redis;
	private namespace: string;
	private compression: boolean;
	private compressionMinSize: number;
	private handlers: Record<string, Set<MessageHandler<any>>>;
	private connectionListeners = new Set<(connected: boolean) => void>();
	private drops = 0;

	constructor(config: Omit<BusConfigRedis, 'type'>) {
		this.namespace = config.namespace;
		this.pub = config.redis;

		// Resubscribing is done in `resubscribe`, which retries failures and reports when it is done.
		// The built-in version leaves a failed attempt as an unhandled rejection.
		this.sub = config.redis.duplicate({ autoResubscribe: false });

		this.sub.on('messageBuffer', (channel, message) => this.messageBufferHandler(channel, message));

		this.sub.on('close', () => {
			this.drops++;
			this.connectionListeners.forEach((listener) => listener(false));
		});

		this.sub.on('ready', () => this.resubscribe());

		this.compression = config.compression ?? true;
		this.compressionMinSize = config.compressionMinSize ?? 1000;
		this.handlers = {};
	}

	async publish<T = unknown>(channel: string, message: T): Promise<void> {
		let binaryArray = serialize(message);

		if (this.compression === true && binaryArray.byteLength >= this.compressionMinSize) {
			binaryArray = await compress(binaryArray);
		}

		await this.pub.publish(withNamespace(channel, this.namespace), uint8ArrayToBuffer(binaryArray));
	}

	async subscribe<T = unknown>(channel: string, callback: MessageHandler<T>): Promise<void> {
		const namespaced = withNamespace(channel, this.namespace);

		const existingSet = this.handlers[namespaced];

		if (existingSet === undefined) {
			const set = new Set<MessageHandler<T>>();
			set.add(callback);
			this.handlers[namespaced] = set;

			await this.sub.subscribe(namespaced);
		} else {
			existingSet.add(callback);
		}
	}

	async unsubscribe<T = unknown>(channel: string, callback: MessageHandler<T>): Promise<void> {
		const namespaced = withNamespace(channel, this.namespace);

		const set = this.handlers[namespaced];

		if (set === undefined) {
			return;
		}

		set.delete(callback);

		if (set.size === 0) {
			delete this.handlers[namespaced];

			await this.sub.unsubscribe(namespaced);
		}
	}

	/**
	 * Calls `listener` with `false` when the subscriber connection drops, and with `true` once it is
	 * subscribed to every channel again. Messages published while it is down are lost for good.
	 */
	onConnectionChange(listener: (connected: boolean) => void): void {
		this.connectionListeners.add(listener);
	}

	/**
	 * Subscribes to every channel on a fresh connection, retrying while that connection stays up
	 * (e.g. after a timeout), then reports the connection as live.
	 */
	private async resubscribe() {
		const dropsAtStart = this.drops;
		let delay = 100;

		while (this.drops === dropsAtStart) {
			const channels = Object.keys(this.handlers);

			try {
				// Subscribing again is a no-op on the Redis side, but the reply confirms the channels are live
				if (channels.length > 0) await this.sub.subscribe(...channels);
			} catch {
				await new Promise((resolve) => setTimeout(resolve, delay).unref());
				delay = Math.min(delay * 2, 5000);
				continue;
			}

			// A drop while confirming means this reply came from a connection that is gone
			if (this.drops !== dropsAtStart) return;

			// A channel added while confirming may not have been subscribed, so confirm again
			if (Object.keys(this.handlers).some((channel) => !channels.includes(channel))) continue;

			this.connectionListeners.forEach((listener) => listener(true));
			return;
		}
	}

	/**
	 * To avoid adding unnecessary active handles in node, we have 1 listener for all messages from
	 * Redis, and call the individual registered callbacks from the handlers object
	 *
	 * @NOTE this method expects the namespaced channel name
	 *
	 * @param channel The namespaced channel the message was sent in
	 * @param message Buffer of the message value that was sent in the given channel
	 */
	private async messageBufferHandler(channel: Buffer, message: Buffer) {
		const namespaced = uint8ArrayToString(bufferToUint8Array(channel));

		if (namespaced in this.handlers === false) {
			return;
		}

		let binaryArray = bufferToUint8Array(message);

		if (this.compression === true && isCompressed(binaryArray)) {
			binaryArray = await decompress(binaryArray);
		}

		const deserialized = deserialize(binaryArray);

		this.handlers[namespaced]?.forEach((callback) => callback(deserialized));
	}
}

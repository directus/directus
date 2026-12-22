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

	constructor(config: Omit<BusConfigRedis, 'type'>) {
		this.namespace = config.namespace;
		this.pub = config.redis;
		this.sub = config.redis.duplicate();
		this.sub.on('messageBuffer', (channel, message) => this.messageBufferHandler(channel, message));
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
		let drops = 0;

		this.sub.on('close', () => {
			drops++;
			listener(false);
		});

		this.sub.on('ready', async () => {
			const dropsAtStart = drops;
			let delay = 100;

			// Keep trying while this connection stays up, e.g. when a confirmation times out
			while (drops === dropsAtStart) {
				const channels = Object.keys(this.handlers);

				try {
					// Subscribing again is a no-op on the Redis side, but the reply confirms the channel is live.
					// One channel per command, as ioredis miscounts replies when a multi-channel command is
					// replayed after a partial acknowledgement.
					for (const channel of channels) {
						// Skip channels whose last handler was removed while confirming, so they aren't rejoined
						if (channel in this.handlers === false) continue;

						await this.sub.subscribe(channel);
					}
				} catch {
					await new Promise((resolve) => setTimeout(resolve, delay).unref());
					delay = Math.min(delay * 2, 5000);
					continue;
				}

				// A drop while confirming means this reply came from a connection that is gone
				if (drops !== dropsAtStart) return;

				// A channel added while confirming may not have been subscribed, so confirm again
				if (Object.keys(this.handlers).some((channel) => !channels.includes(channel))) continue;

				listener(true);
				return;
			}
		});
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

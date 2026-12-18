# Private migration to an Azure student VM

This kit does not provision resources or change billing. Verify the subscription is Azure for Students with the spending limit enabled, enough remaining credit, an eligible free Linux VM allowance in the selected region, and no paid marketplace items. Count network, address and disk usage separately. Do not upgrade to pay-as-you-go. A stopped subscription cannot publish.

Use one clean x86-64 Linux VM with Docker Compose v2 or later, OpenSSL, Bash, and a DNS label pointing to the public address. Allow inbound HTTPS and HTTP for Caddy. Restrict SSH to the operator. The 1 GiB VM profile uses one browser session. Use remote inference for larger models and avoid simultaneous heavy jobs.

Extract the private migration archive in the VM user's home directory. Keep the database and .env private. From the extracted directory run `bash waypoint/azure/install.sh your-vm-hostname` with the actual DNS name. The script verifies the kit, builds the image, imports only the held snapshot into an empty volume, then tests persistent storage and a browser frame. It generates fresh secrets on first use. Never share .env or paste it into chat.

Verify HTTPS, all three previews and a restart before replacing any existing deployment. Reconfigure any external model credentials separately. Register /oauth/youtube and /oauth/instagram under the new HTTPS origin, then authorize destinations through the studio. Configure the approved source library and YouTube key before relying on unattended discovery. Only one deployment should have posting enabled at a time. Leave the old service paused until the new one is verified.

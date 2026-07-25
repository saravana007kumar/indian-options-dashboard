/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
  // @cursor/sdk is Node-native; keep it out of the webpack bundle
  serverExternalPackages: ["@cursor/sdk"],
};
module.exports = nextConfig;

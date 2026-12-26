/** @type {import('next').NextConfig} */
const nextConfig = {
  // output: 'export',
  images: {
      remotePatterns: [
        {
          protocol: "https",
          hostname: "api.microlink.io",
          pathname: "/**", // Allow all paths under this domain
        },
      ],
  },
};

export default nextConfig;
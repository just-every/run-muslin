export default ({token}) => JSON.stringify([{
  id: 'gallery', controllerId: 'gallery_controller', mode: 'provider',
  permissionOrigin: 'https://studio.example.com', baseUrl: 'https://publisher.example.com/v1/', bearerToken: token
}])
